import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { E2E_FIXTURE } from "../../scripts/lib/foundation-e2e-target.mjs";
import { navFor } from "../../src/lib/admin/nav";
import { needsRecentCode, REFRESH_CHECK_PATH } from "../../src/lib/admin/refresh-check";
import {
  browserSessionCookies,
  queryTestCopy,
  readTestCopy,
  type SessionOptions,
} from "./support/test-copy";

// An open staff page refreshes itself in the background. Nobody asked for
// that, so it never moves the person or clears their typing, for each staff
// role at computer and phone sizes, on the private test copy: a page whose
// authenticator code has become too old stays as it is and offers to confirm.
// Opening a page, or pressing something that needs a newer code, still goes to
// the two-step page, and ended staff access stops the refresh.
//
// The copy has a moderator and an admin. For the governor the moderator's role
// is changed for these tests only (a trusted local step on the copy) and set
// back afterwards. Time passes by moving the page's own clock; an older code
// is a real local session whose authenticator step local Auth recorded earlier.

const APP_ORIGIN = `http://127.0.0.1:${E2E_FIXTURE.appPort}`;
const API_ORIGIN = `http://127.0.0.1:${E2E_FIXTURE.apiPort}`;
const TWENTY_MINUTES = { authenticatorAgeSeconds: 20 * 60 };
const THIRTEEN_HOURS = { authenticatorAgeSeconds: 13 * 3600 };

const ROLES = [
  { role: "moderator", staffRole: "moderator", person: "moderator" },
  { role: "governor", staffRole: "governance_controller", person: "moderator" },
  { role: "admin", staffRole: "admin", person: "admin" },
] as const;
type Who = (typeof ROLES)[number];

const SIZES = [
  { name: "computer", viewport: { width: 1280, height: 720 } },
  { name: "phone", viewport: { width: 375, height: 667 } },
] as const;

test.use({ serviceWorkers: "block" });

/** Sets the fixture moderator's role on the copy. */
function setModeratorRole(role: "moderator" | "governor") {
  queryTestCopy(
    `update private.staff_roles set role = '${role}' where revoked_at is null and user_id = ` +
      "(select id from auth.users where email = 'moderator@verifymzansi.test');"
  );
}

/** Removes the fixture moderator's staff role on the copy, or gives it back. */
function setModeratorAccess(access: "removed" | "given") {
  queryTestCopy(
    `update private.staff_roles set ${access === "removed" ? "revoked_at = now(), revoked_by = user_id" : "revoked_at = null, revoked_by = null"} ` +
      "where user_id = (select id from auth.users where email = 'moderator@verifymzansi.test');"
  );
}

/** Gives the browser this person's session, in place of any it had. */
async function useSession(context: BrowserContext, who: Who, options?: SessionOptions) {
  const { cookies } = await browserSessionCookies(readTestCopy(), who.person, options);
  // Only the session: the site's other cookies stay, as they would in use.
  await context.clearCookies({ name: /^sb-/ });
  await context.addCookies(cookies.map((cookie) => ({ ...cookie, url: APP_ORIGIN })));
}

/** Only the copy's website and its gateway; anything else is aborted. */
async function keepLocal(context: BrowserContext) {
  await context.route("**/*", (route) => {
    const { origin } = new URL(route.request().url());
    return origin === APP_ORIGIN || origin === API_ORIGIN
      ? route.continue()
      : route.abort("blockedbyclient");
  });
}

/** Opens a page and waits until it is interactive (the bell reads its notices). */
async function openPage(page: Page, path: string) {
  await page.clock.install();
  const interactive = page.waitForResponse(
    (response) => new URL(response.url()).pathname === "/api/notifications"
  );
  await page.goto(path);
  await interactive;
  await expect(page).toHaveURL(APP_ORIGIN + path);
  await expect(page.locator("main h1")).toBeVisible({ timeout: 20_000 });
}

/** Requests the page makes for itself or to ask whether it may refresh. */
function watchRefreshes(page: Page) {
  const seen = { checks: 0, pages: 0 };
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === REFRESH_CHECK_PATH) seen.checks += 1;
    else if (request.headers()["rsc"] === "1" && !request.headers()["next-router-prefetch"])
      seen.pages += 1;
  });
  return seen;
}

/** Two minutes pass, so the page refreshes itself; waits for the server's answer. */
async function twoMinutesPass(page: Page) {
  const asked = page.waitForResponse(
    (response) => new URL(response.url()).pathname === REFRESH_CHECK_PATH,
    { timeout: 15_000 }
  );
  await page.clock.fastForward(121_000);
  return (await asked).status();
}

const confirmLink = (page: Page) => page.getByRole("link", { name: "Confirm to see this" });

for (const who of ROLES) {
  test.describe(`background refresh: ${who.role}`, () => {
    test.beforeAll(() => {
      if (who.person === "moderator") setModeratorRole(who.role);
    });
    test.afterAll(() => {
      if (who.person === "moderator") setModeratorRole("moderator");
    });
    test.beforeEach(({ context }) => keepLocal(context));

    for (const size of SIZES)
      test.describe(`${size.name} size`, () => {
        test.use({ viewport: size.viewport });

        test("a code that became too old leaves the page and offers to confirm", async ({
          context,
          page,
        }) => {
          // A moderator's Home opens with any code from the last 12 hours.
          const older = who.role === "moderator" ? THIRTEEN_HOURS : TWENTY_MINUTES;
          await useSession(context, who);
          await openPage(page, "/admin");
          await page.locator("main h1").evaluate((heading) => (heading.dataset.kept = "yes"));
          await useSession(context, who, older);
          const seen = watchRefreshes(page);
          await twoMinutesPass(page);

          await expect(confirmLink(page)).toBeInViewport({ ratio: 1 });
          await expect(page).toHaveURL(`${APP_ORIGIN}/admin`);
          await expect(page.locator("main h1")).toHaveAttribute("data-kept", "yes");
          expect(seen.pages, "no page was asked for").toBe(0);
          expect(
            await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
            "the message fits the screen"
          ).toBe(true);

          // The two-step page, set to come back to the same page.
          await confirmLink(page).click();
          await expect(page).toHaveURL(
            (url) =>
              (url.pathname === "/staff/two-step" || url.pathname === "/account/two-step") &&
              url.searchParams.get("next") === "/admin"
          );
        });

        test("ended access stops the refresh and leaves the page", async ({ context, page }) => {
          await useSession(context, who);
          await openPage(page, "/admin");
          await context.clearCookies();
          const seen = watchRefreshes(page);
          expect(await twoMinutesPass(page)).toBe(401);
          await expect(page.getByRole("link", { name: "Sign in", exact: true })).toBeInViewport();
          await expect(page).toHaveURL(`${APP_ORIGIN}/admin`);

          await page.clock.fastForward(121_000);
          await page.clock.fastForward(121_000);
          await page.evaluate(() => window.dispatchEvent(new Event("focus")));
          await page.waitForTimeout(500);
          expect(seen).toEqual({ checks: 1, pages: 0 });
        });

        if (who.role === "moderator")
          test("a removed staff role stops the refresh and leaves the page", async ({
            context,
            page,
          }) => {
            await useSession(context, who);
            await openPage(page, "/admin");
            const seen = watchRefreshes(page);
            setModeratorAccess("removed");
            try {
              expect(await twoMinutesPass(page)).toBe(403);
              await expect(page.getByText("Your staff access has changed.")).toBeInViewport();
              await expect(page).toHaveURL(`${APP_ORIGIN}/admin`);
              await page.clock.fastForward(121_000);
              await page.waitForTimeout(500);
              expect(seen).toEqual({ checks: 1, pages: 0 });
            } finally {
              setModeratorAccess("given");
            }
          });

        if (who.role === "moderator")
          test("a page that opens with an older code keeps updating", async ({ context, page }) => {
            await useSession(context, who, TWENTY_MINUTES);
            await openPage(page, "/admin/support");
            const refreshed = page.waitForRequest((request) => request.headers()["rsc"] === "1");
            expect(await twoMinutesPass(page)).toBe(200);
            await refreshed;
            await expect(page).toHaveURL(`${APP_ORIGIN}/admin/support`);
            await expect(confirmLink(page)).toHaveCount(0);
          });
        else
          test("typing and an open dialog stay when the code becomes too old", async ({
            context,
            page,
          }) => {
            await useSession(context, who);
            await openPage(page, "/admin/governance/roles");
            await page.getByLabel("User email").fill("someone@verifymzansi.test");
            await page.getByLabel("New role").selectOption({ index: 1 });
            await page.getByLabel("Reason", { exact: true }).fill("Half a sentence that must stay");
            await page.getByRole("button", { name: "Assign role" }).click();
            const dialog = page.getByRole("dialog", { name: "Confirm Role Change" });
            await expect(dialog).toBeVisible();

            // Still in time: the page may refresh, but waits for the person.
            const seen = watchRefreshes(page);
            expect(await twoMinutesPass(page)).toBe(200);
            await page.waitForTimeout(500);
            expect(seen.pages).toBe(0);

            await useSession(context, who, TWENTY_MINUTES);
            await twoMinutesPass(page);
            await expect(page.getByText("This page has stopped updating")).toBeVisible();
            await expect(dialog).toBeVisible();
            await expect(dialog).toContainText("Half a sentence that must stay");

            // Pressing an action that needs a newer code still goes there.
            await dialog.getByRole("button", { name: "Confirm Assignment" }).click();
            await expect(page).toHaveURL(
              (url) =>
                url.pathname === "/staff/two-step" &&
                url.searchParams.get("next") === "/admin/governance/roles"
            );
          });
      });

    // One size is enough: the server decides this.
    test("a page opened with an older code goes to the two-step page, and pages that keep updating do not", async ({
      context,
    }) => {
      test.setTimeout(180_000);
      await useSession(context, who, TWENTY_MINUTES);
      const wrong: string[] = [];
      let sent = 0;
      for (const { href } of navFor(who.staffRole).flatMap(({ items }) => items)) {
        const page = await context.newPage();
        // A page that streams moves on by itself after it has started.
        await page.goto(href, { waitUntil: "commit" });
        const settled = page
          .locator("main h1")
          .first()
          .waitFor({ timeout: 20_000 })
          .then(() => new URL(page.url()));
        const { pathname, searchParams } = await settled;
        await page.close();
        if (pathname === "/staff/two-step") {
          sent += 1;
          if (!needsRecentCode(href, who.staffRole)) wrong.push(`${href} needs a newer code`);
          if (searchParams.get("next")?.split("?")[0] !== href)
            wrong.push(`${href} return address`);
        }
      }
      expect(wrong).toEqual([]);
      if (who.role !== "moderator") expect(sent).toBeGreaterThan(3);
    });
  });
}
