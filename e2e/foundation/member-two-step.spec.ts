import { randomUUID } from "node:crypto";
import { expect, test, type BrowserContext } from "@playwright/test";
import { E2E_FIXTURE } from "../../scripts/lib/foundation-e2e-target.mjs";
import {
  browserSessionCookies,
  queryTestCopy,
  readTestCopy,
  totpCode,
  type Person,
  type SessionOptions,
} from "./support/test-copy";
import { hydrated, setUpAuthenticator } from "./support/sign-in-form";
import { registerUnreviewedMember, type VerifiedMember } from "./support/verified-member";

// The member second sign-in step (checklist item 53), on the restored website
// in foundation mode against the private test copy:
// - a member sets up an authenticator app from Profile > Account; after a new
//   password-only sign-in the website asks for the code, then opens the page;
//   the member turns it off again with a code;
// - an account holding a live business sticker and no app is sent to set one
//   up, with no way to skip it.

const APP_ORIGIN = `http://127.0.0.1:${E2E_FIXTURE.appPort}`;
const API_ORIGIN = `http://127.0.0.1:${E2E_FIXTURE.apiPort}`;

test.use({ serviceWorkers: "block" });
test.describe.configure({ mode: "serial" });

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

async function signInBrowser(context: BrowserContext, person: Person, options?: SessionOptions) {
  const session = await browserSessionCookies(readTestCopy(), person, options);
  await context.addCookies(session.cookies.map((cookie) => ({ ...cookie, url: APP_ORIGIN })));
}

let member: VerifiedMember;
let sticker: VerifiedMember;

test.describe("member two-step sign-in", () => {
  test.beforeAll(async () => {
    test.setTimeout(120_000);
    member = await registerUnreviewedMember("twostep");
    sticker = await registerUnreviewedMember("sticker");
  });

  test("set up from Profile, asked for the code at the next sign-in, turned off", async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    const first = await browser.newContext({ serviceWorkers: "block" });
    const outside = await guard(first);
    await signInBrowser(first, member);
    const page = await first.newPage();
    await page.goto("/dashboard/profile#account");
    await page.getByRole("tab", { name: "Account" }).click();
    await expect(
      page.getByText("Ask for a code from an authenticator app when you sign in")
    ).toBeVisible();
    await page.getByRole("link", { name: "Set up" }).click();
    await page.waitForURL((url) => url.pathname === "/account/two-step");
    await expect(page.getByRole("heading", { level: 1, name: "Two-step sign-in" })).toBeVisible();
    // Optional for this member: a way back without setting it up.
    await expect(page.getByRole("link", { name: "Not now" })).toBeVisible();
    const secret = await setUpAuthenticator(page, totpCode);
    await page.waitForURL((url) => url.pathname === "/dashboard/profile");
    await first.close();

    // A new sign-in with the password only: the website asks for the code.
    const second = await browser.newContext({ serviceWorkers: "block" });
    const outsideSecond = await guard(second);
    await signInBrowser(second, member, { passwordOnly: true });
    const next = await second.newPage();
    await next.goto("/dashboard/profile");
    await next.waitForURL(
      (url) =>
        url.pathname === "/account/two-step" &&
        url.searchParams.get("next") === "/dashboard/profile"
    );
    await expect(next.getByText("Enter the code from your authenticator app.")).toBeVisible();
    await expect(next.getByRole("link", { name: "Not now" })).toHaveCount(0);
    await hydrated(next.getByRole("button", { name: "Verify code" }));
    await next.getByLabel("6-digit code").fill(totpCode(secret));
    await next.getByRole("button", { name: "Verify code" }).click();
    await next.waitForURL((url) => url.pathname === "/dashboard/profile");

    // Turning it off asks for a current code. The profile arrived by a full
    // page load: wait until its tabs can take a click.
    const accountTab = next.getByRole("tab", { name: "Account" });
    await hydrated(accountTab);
    await accountTab.click();
    await expect(next.getByText(/^On since /)).toBeVisible();
    await next.getByRole("button", { name: "Turn off" }).click();
    await next.getByLabel("Authenticator code").fill(totpCode(secret));
    await next.getByRole("button", { name: "Verify authenticator" }).click();
    await expect(next.getByRole("link", { name: "Set up" })).toBeVisible();
    expect(
      queryTestCopy(
        `select count(*) from auth.mfa_factors where user_id='${member.id}' and status='verified';`
      )
    ).toBe("0");
    expect(outside).toEqual([]);
    expect(outsideSecond).toEqual([]);
    await second.close();
  });

  test("a business with a live sticker must set up an authenticator app", async ({ browser }) => {
    test.setTimeout(120_000);
    // Trusted local step: an approved, unexpired CIPC check (a sticker), as
    // the staff decision leaves it.
    queryTestCopy(
      `set session_replication_role = replica;
      insert into private.frontend_business_checks(id, business_id, owner_id, kind, status, decided_at, expires_at)
        values ('${randomUUID()}', '${randomUUID()}', '${sticker.id}', 'cipc', 'approved', now(), now() + interval '30 days');
      set session_replication_role = origin;`
    );
    const context = await browser.newContext({ serviceWorkers: "block" });
    const outside = await guard(context);
    await signInBrowser(context, sticker);
    const page = await context.newPage();
    await page.goto("/dashboard");
    await page.waitForURL(
      (url) =>
        url.pathname === "/account/two-step" &&
        url.searchParams.get("setup") === "1" &&
        url.searchParams.get("next") === "/dashboard"
    );
    await expect(page.getByText("Your account needs an authenticator app.")).toBeVisible();
    await expect(page.getByRole("link", { name: "Not now" })).toHaveCount(0);
    await setUpAuthenticator(page, totpCode);
    await page.waitForURL((url) => url.pathname === "/dashboard");
    expect(outside).toEqual([]);
    await context.close();
  });
});
