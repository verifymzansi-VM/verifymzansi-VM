import { randomBytes } from "node:crypto";
import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { E2E_FIXTURE } from "../../scripts/lib/foundation-e2e-target.mjs";
import {
  browserSessionCookies,
  latestMailTo,
  queryTestCopy,
  readTestCopy,
  unusedPhoneNumber,
  type Person,
} from "./support/test-copy";
import {
  registerUnreviewedMember,
  registerVerifiedMember,
  type VerifiedMember,
} from "./support/verified-member";

// The partner programme (frontend ledger group 979,
// 20261204101513_partner_programme.sql), on the restored website against the
// private test copy:
// - an admin creates a partner; switching them on is refused, in words, until
//   the partner accepts the partner agreement on their partner page;
// - the partner accepts with their typed full name and the admin switches
//   them on;
// - a person opens the partner's link, signs up through /register and is
//   linked to the partner when they confirm the email;
// - a new member who came without the link types the partner's code in the
//   box on the dashboard and is linked.
// Only the invitations are trusted local SQL steps (as in production, an
// owner SQL session or the staff command). Nothing leaves the copy.

const APP_ORIGIN = `http://127.0.0.1:${E2E_FIXTURE.appPort}`;
const API_ORIGIN = `http://127.0.0.1:${E2E_FIXTURE.apiPort}`;
const CAPTCHA_STAND_IN = "local-fixture-captcha-stand-in";
const CODE = `E2E${randomBytes(3).toString("hex").toUpperCase()}`;

test.use({ serviceWorkers: "block" });
test.describe.configure({ mode: "serial" });

let partner: VerifiedMember;

const sql = (value: string) => `'${value.replaceAll("'", "''")}'`;

/** Only the copy's website and its gateway; the site's CAPTCHA test token on
 * /register is swapped for the stand-in the copy's local Auth accepts (as in
 * member-post-publish.spec.ts). */
async function guard(context: BrowserContext) {
  const outside: string[] = [];
  await context.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== APP_ORIGIN && url.origin !== API_ORIGIN) {
      outside.push(url.origin);
      return route.abort("blockedbyclient");
    }
    if (url.origin === APP_ORIGIN && url.pathname === "/api/auth/register") {
      const body = JSON.parse(request.postData() ?? "{}");
      if (body.turnstileToken === "dev-turnstile-bypass")
        return route.continue({
          postData: JSON.stringify({ ...body, turnstileToken: CAPTCHA_STAND_IN }),
        });
    }
    return route.continue();
  });
  return outside;
}

async function hydrated(locator: Locator) {
  await expect(locator).toBeVisible();
  await expect
    .poll(() =>
      locator.evaluate((element) => Object.keys(element).some((key) => key.startsWith("__react")))
    )
    .toBe(true);
}

async function signInBrowser(context: BrowserContext, person: Person) {
  const session = await browserSessionCookies(readTestCopy(), person);
  await context.addCookies(session.cookies.map((cookie) => ({ ...cookie, url: APP_ORIGIN })));
}

/** Answers the staff panel's reason prompt. */
function answerPrompts(page: Page, answer: string) {
  page.on("dialog", (dialog) => void dialog.accept(answer));
}

function linkedPartner(accountId: string) {
  return queryTestCopy(
    `select coalesce((select p.code from private.account_acquisitions a ` +
      `join private.partners p on p.id = a.partner_id where a.account_id = ${sql(accountId)}), 'none');`
  );
}

test.describe("partner programme", () => {
  test.beforeAll(async () => {
    test.setTimeout(120_000);
    partner = await registerVerifiedMember("partner");
  });

  test("staff create a partner, the partner accepts the agreement, staff switch them on", async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    const staff = await browser.newContext();
    const outside = await guard(staff);
    await signInBrowser(staff, "admin");
    const admin = await staff.newPage();
    answerPrompts(admin, "Synthetic partner programme check");
    await admin.goto("/admin/partners");
    await expect(
      admin.getByRole("heading", { level: 1, name: "Partners & Commission" })
    ).toBeVisible();
    await expect(admin.getByLabel(/rate/i)).toHaveCount(0);
    const account = admin.getByLabel("Partner account ID");
    await hydrated(account);
    await account.fill(partner.id);
    await admin.getByLabel("Referral code").fill(CODE);
    await admin.getByLabel("Reason (audited)").fill("Synthetic partner programme check");
    await admin.getByRole("button", { name: "Create partner" }).click();
    await expect(admin.getByRole("status").filter({ hasText: "Partner created" })).toBeVisible();

    const row = admin.getByRole("listitem").filter({ hasText: CODE });
    await expect(row.getByText("Agreement not accepted yet")).toBeVisible();
    await row.getByRole("button", { name: "Activate" }).click();
    await expect(
      admin.getByRole("alert").filter({ hasText: "has not accepted the partner agreement" })
    ).toBeVisible();

    // The partner accepts on their own page.
    const own = await browser.newContext();
    outside.push(...(await guard(own)));
    await signInBrowser(own, partner);
    const partnerPage = await own.newPage();
    await partnerPage.goto("/dashboard/partner");
    await expect(partnerPage.getByRole("heading", { name: "Partner agreement" })).toBeVisible();
    const name = partnerPage.getByLabel("Your full name");
    await hydrated(name);
    await name.fill(`${partner.firstName} ${partner.lastName}`);
    await partnerPage.getByRole("button", { name: "I accept" }).click();
    await expect(partnerPage.getByRole("heading", { name: "Partner agreement" })).toHaveCount(0);
    await expect(partnerPage.getByText(CODE, { exact: true })).toBeVisible();

    await admin.reload();
    const accepted = admin.getByRole("listitem").filter({ hasText: CODE });
    await expect(
      accepted.getByText(`by ${partner.firstName} ${partner.lastName}`, { exact: false })
    ).toBeVisible();
    await accepted.getByRole("button", { name: "Activate" }).click();
    await expect(accepted.getByRole("button", { name: "Suspend" })).toBeVisible();
    expect(queryTestCopy(`select status from private.partners where code = ${sql(CODE)};`)).toBe(
      "active"
    );
    expect(outside).toEqual([]);
    await staff.close();
    await own.close();
  });

  test("a person who opens the partner's link and signs up is linked to the partner", async ({
    context,
    page,
  }) => {
    test.setTimeout(120_000);
    const outside = await guard(context);
    const email = `e2e-partner-ref-${randomBytes(4).toString("hex")}@verifymzansi.test`;
    const password = `Local-${randomBytes(9).toString("hex")}-A1`;
    queryTestCopy(`insert into private.member_invitations(email) values (${sql(email)});`);

    await page.goto(`/?ref=${CODE.toLowerCase()}`);
    await expect
      .poll(async () =>
        decodeURIComponent(
          (await context.cookies(APP_ORIGIN)).find((c) => c.name === "vm_acq")?.value ?? ""
        )
      )
      .toContain(CODE);

    const sentAfter = Date.now() - 1000;
    await page.goto("/register");
    await hydrated(page.getByLabel("First name"));
    await page.getByLabel("First name").fill("Sipho");
    await page.getByLabel("Last name").fill("Referred");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("SA mobile number").fill(unusedPhoneNumber("+2773").replace("+27", "0"));
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByLabel("Confirm password").fill(password);
    await page.locator("#acceptTerms").check();
    await page.getByRole("button", { name: "Create account" }).click();
    await page.waitForURL(`${APP_ORIGIN}/login?registered=invite`);
    await expect(page.getByText(/we've sent it a confirmation link/)).toBeVisible();
    await page.waitForLoadState("networkidle");

    // Confirm from the mail catcher, in the same browser (it holds the cookie).
    const mail = await latestMailTo(email, { after: sentAfter });
    const link = mail.text.match(/http:\/\/127\.0\.0\.1:\d+\/auth\/v1\/verify\?[^\s)\]>"]+/)?.[0];
    expect(link, "confirmation link").toBeTruthy();
    await page.goto((link as string).replaceAll("&amp;", "&"));
    await page.waitForURL(/\/dashboard/);
    const id = queryTestCopy(`select id from auth.users where email = ${sql(email)};`);
    // Recorded in the background after the confirmation.
    await expect.poll(() => linkedPartner(id), { timeout: 15_000 }).toBe(CODE);
    expect(outside).toEqual([]);
  });

  test("a new member links the partner by typing the code on the dashboard", async ({
    context,
    page,
  }) => {
    test.setTimeout(120_000);
    const outside = await guard(context);
    const member = await registerUnreviewedMember("partnercodebox");
    expect(linkedPartner(member.id)).toBe("none");
    await signInBrowser(context, member);
    await page.goto("/dashboard");
    const box = page.getByRole("region", { name: "Partner code" });
    await expect(
      box.getByRole("heading", { name: "Were you referred by a partner?" })
    ).toBeVisible();
    const field = box.getByLabel("Enter their code");
    await hydrated(field);
    await field.fill(CODE.toLowerCase());
    await box.getByRole("button", { name: "Link" }).click();
    await expect(box.getByRole("status")).toHaveText(`Linked to partner code ${CODE}.`);
    expect(linkedPartner(member.id)).toBe(CODE);

    // Once linked, the box no longer shows.
    await page.reload();
    await expect(page.getByRole("region", { name: "Partner code" })).toHaveCount(0);
    expect(outside).toEqual([]);
  });
});
