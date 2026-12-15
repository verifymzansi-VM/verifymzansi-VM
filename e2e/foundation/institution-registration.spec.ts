import { randomUUID } from "node:crypto";
import { expect, test, type BrowserContext } from "@playwright/test";
import { E2E_FIXTURE } from "../../scripts/lib/foundation-e2e-target.mjs";
import {
  browserSessionCookies,
  queryTestCopy,
  readTestCopy,
  totpCode,
  type Person,
} from "./support/test-copy";
import { hydrated, setUpAuthenticator } from "./support/sign-in-form";
import { registerVerifiedMember, type VerifiedMember } from "./support/verified-member";

// Institution self-registration (checklist item 88), on the restored website
// in foundation mode against the private test copy:
// - an ID-reviewed member fills in Register your institution with a letter on
//   letterhead (a small PDF) and sends it for review;
// - staff see it under Registrations waiting, open the letter and approve it
//   (the reason prompt answered); the institution exists as membership only
//   with the member as its owner administrator, and is not listed yet;
// - the member accepts the agreement on the organisation console, and the
//   institution's public page is then listed.

const APP_ORIGIN = `http://127.0.0.1:${E2E_FIXTURE.appPort}`;
const API_ORIGIN = `http://127.0.0.1:${E2E_FIXTURE.apiPort}`;

test.use({ serviceWorkers: "block" });
test.describe.configure({ mode: "serial" });

const suffix = randomUUID().slice(0, 8);
const name = `E2E Tourism Association ${suffix}`;
// A minimal one-page PDF (synthetic).
const LETTER = Buffer.from(
  "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n" +
    "3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n"
);

let member: VerifiedMember;

async function guard(context: BrowserContext) {
  const outside: string[] = [];
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin === APP_ORIGIN || url.origin === API_ORIGIN) return route.continue();
    outside.push(url.origin);
    return route.abort("blockedbyclient");
  });
  return outside;
}

async function signInBrowser(context: BrowserContext, person: Person) {
  const session = await browserSessionCookies(readTestCopy(), person);
  await context.addCookies(session.cookies.map((cookie) => ({ ...cookie, url: APP_ORIGIN })));
}

const organisationOf = () =>
  queryTestCopy(
    `select coalesce((select organisation_id::text from private.organisation_registrations
       where applicant_id='${member.id}' and status='approved'),'');`
  );

test.describe("institution self-registration", () => {
  test.beforeAll(async () => {
    test.setTimeout(120_000);
    member = await registerVerifiedMember("institution");
  });

  test.afterAll(() => {
    const org = member ? organisationOf() : "";
    if (org) queryTestCopy(`delete from private.organisations where id='${org}';`);
  });

  test("register, staff approve, accept the agreement, listed", async ({ browser }) => {
    test.setTimeout(180_000);
    // The member registers the institution.
    const own = await browser.newContext({ serviceWorkers: "block" });
    const outside = await guard(own);
    await signInBrowser(own, { email: member.email, password: member.password });
    const page = await own.newPage();
    await page.goto("/organisations/register");
    await expect(
      page.getByRole("heading", { level: 1, name: "Register your institution" })
    ).toBeVisible();
    await page.getByLabel("Institution name").fill(name);
    await page.getByLabel("Type").selectOption("tourism_association");
    await page.getByLabel("Website (optional)").fill("https://tourism.example.org");
    await page.getByLabel("Official email").fill("info@tourism.example.org");
    await page
      .getByLabel(/Letter on letterhead/)
      .setInputFiles({ name: "letter.pdf", mimeType: "application/pdf", buffer: LETTER });
    await page.getByRole("button", { name: "Send for review" }).click();
    await expect(page.getByRole("status")).toContainText("We phone your institution");

    // Staff open the letter and approve it.
    const staff = await browser.newContext({ serviceWorkers: "block" });
    await guard(staff);
    await signInBrowser(staff, "admin");
    const staffPage = await staff.newPage();
    await staffPage.goto("/admin/organisations");
    const row = staffPage.getByRole("listitem").filter({ hasText: name });
    await expect(row).toBeVisible();
    const letter = row.getByRole("link", { name: "Open the letter" });
    await expect(letter).toBeVisible();
    const response = await staff.request.get(String(await letter.getAttribute("href")));
    expect(response.status()).toBe(200);
    staffPage.once("dialog", (dialog) => dialog.accept("Switchboard call made (synthetic)."));
    await row.getByRole("button", { name: "Approve" }).click();
    await expect(staffPage.getByText("Institution created")).toBeVisible();
    await staff.close();

    const org = organisationOf();
    expect(org).not.toBe("");
    const slug = queryTestCopy(`select slug from private.organisations where id='${org}';`);
    expect(
      queryTestCopy(
        `select o.programme_status||':'||a.role from private.organisations o join private.organisation_admins a
         on a.organisation_id=o.id where o.id='${org}' and a.account_id='${member.id}';`
      )
    ).toBe("affiliation_only:owner");
    // Not listed before the agreement.
    expect((await own.request.get(`/organisation/${slug}`)).status()).toBe(404);

    // The member, now an organisation administrator, must set up an
    // authenticator app first (checklist item 53); then the console opens.
    await page.goto(`/dashboard/organisation/${slug}`);
    await page.waitForURL((url) => url.pathname === "/account/two-step");
    await expect(page.getByText("Your account needs an authenticator app.")).toBeVisible();
    await expect(page.getByRole("link", { name: "Not now" })).toHaveCount(0);
    await setUpAuthenticator(page, totpCode);
    await page.waitForURL((url) => url.pathname === `/dashboard/organisation/${slug}`);
    // The member accepts the agreement on the console; the page is listed.
    // The console arrived by a full page load: wait until it can take a click.
    const accept = page.getByRole("button", { name: "I accept" });
    await hydrated(accept);
    await accept.click();
    await expect(page.getByRole("button", { name: "I accept" })).toHaveCount(0);
    expect((await own.request.get(`/organisation/${slug}`)).status()).toBe(200);
    expect(outside).toEqual([]);
    await own.close();
  });
});
