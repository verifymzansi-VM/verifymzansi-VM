import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { E2E_FIXTURE } from "../../scripts/lib/foundation-e2e-target.mjs";
import { ADMIN_NAV, navFor, navPages } from "../../src/lib/admin/nav";
import { browserSessionCookies, queryTestCopy, readTestCopy } from "./support/test-copy";

// The staff menu stays in place, on the restored website in foundation mode
// against the private test copy, for each staff role at computer and phone
// sizes: choosing a section keeps the menu's own scroll position, marks the
// new section and opens its page at the top; the header and the menu stay in
// view while the page scrolls; and wide content never moves the page sideways.
//
// The copy has a moderator and an admin. For the governor the moderator's role
// is changed for these tests only (a trusted local step on the copy) and set
// back afterwards.

const APP_ORIGIN = `http://127.0.0.1:${E2E_FIXTURE.appPort}`;
const API_ORIGIN = `http://127.0.0.1:${E2E_FIXTURE.apiPort}`;

const ROLES = [
  { role: "moderator", staffRole: "moderator", person: "moderator", label: "Moderator" },
  { role: "governor", staffRole: "governance_controller", person: "moderator", label: "Governor" },
  { role: "admin", staffRole: "admin", person: "admin", label: "Admin" },
] as const;

/** Each menu item with tabs, and the addresses of the tabs a role may open. */
const LIVE_POSTS = ["/admin/mzansi-market", "/admin/businesses", "/admin/tourism-events"];
const DECISIONS = ["escalations", "appeals", "enforcement", "oversight"].map(
  (page) => `/admin/governance/${page}`
);
const TABS: Record<(typeof ROLES)[number]["role"], Record<string, string[]>> = {
  moderator: { "Live posts": LIVE_POSTS },
  governor: {
    "Live posts": LIVE_POSTS,
    Decisions: DECISIONS,
    System: ["/admin/audit-log", "/admin/operations"],
  },
  admin: {
    "Live posts": LIVE_POSTS,
    Decisions: DECISIONS,
    Money: ["/admin/payments", "/admin/packages", "/admin/house-slots"],
    System: ["/admin/audit-log", "/admin/operations", "/admin/feature-flags"],
    Tools: [
      "/admin/organisations",
      "/admin/partners",
      "/admin/free-credits",
      "/admin/social-sharing",
    ],
  },
};

test.use({ serviceWorkers: "block" });

/** Only the copy's website and its gateway; anything else is aborted. */
async function openAdmin(context: BrowserContext, page: Page, who: (typeof ROLES)[number]) {
  await context.route("**/*", (route) => {
    const { origin } = new URL(route.request().url());
    return origin === APP_ORIGIN || origin === API_ORIGIN
      ? route.continue()
      : route.abort("blockedbyclient");
  });
  const { cookies } = await browserSessionCookies(readTestCopy(), who.person);
  await context.addCookies(cookies.map((cookie) => ({ ...cookie, url: APP_ORIGIN })));
  // The bell reads its notices once the page is interactive: before that a
  // click would load the next page in full instead of moving within the site.
  const interactive = page.waitForResponse(
    (response) => new URL(response.url()).pathname === "/api/notifications"
  );
  await page.goto("/admin");
  await interactive;
  await expect(page.getByRole("banner").getByText(who.label, { exact: true })).toBeVisible();
  await expect(page.locator("main h1")).toBeVisible({ timeout: 20_000 });
}

/** Sets the fixture moderator's role on the copy. */
function setModeratorRole(role: "moderator" | "governor") {
  queryTestCopy(
    `update private.staff_roles set role = '${role}' where revoked_at is null and user_id = ` +
      "(select id from auth.users where email = 'moderator@verifymzansi.test');"
  );
}

/** Makes the page taller and wider than the screen, whatever the copy holds:
 * blank space below the page, and a very wide block beside it. */
async function makePageLongAndWide(page: Page) {
  await page.locator("main").evaluate((main) => {
    const block = document.createElement("div");
    block.style.width = "3000px";
    block.style.height = "2000px";
    main.append(block);
  });
}

async function top(locator: Locator) {
  return locator.evaluate((element) => Math.round(element.getBoundingClientRect().top));
}

async function bottom(locator: Locator) {
  return locator.evaluate((element) => Math.round(element.getBoundingClientRect().bottom));
}

/** Scrolls the window by `y`, trying to move it sideways too. */
async function scrollPage(page: Page, y: number) {
  await page.evaluate((to) => window.scrollTo({ left: 500, top: to, behavior: "instant" }), y);
  await expect.poll(() => page.evaluate(() => Math.round(window.scrollY))).toBe(y);
  expect(await page.evaluate(() => window.scrollX), "the page moved sideways").toBe(0);
}

/** A plain mouse click where the button is. Playwright's own click first
 * scrolls the button into view, which in WebKit moves the page by itself. */
async function pressInPlace(page: Page, button: Locator) {
  const box = await button.boundingBox();
  if (!box) throw new Error("The button is not on screen");
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

for (const who of ROLES) {
  test.describe(`staff menu: ${who.role}`, () => {
    test.beforeAll(() => {
      if (who.person === "moderator") setModeratorRole(who.role);
    });
    test.afterAll(() => {
      if (who.person === "moderator") setModeratorRole("moderator");
    });

    test.describe("computer size", () => {
      // Short enough that every role's menu is longer than the screen.
      test.use({ viewport: { width: 1280, height: 420 } });

      test("the menu keeps its place when a section is chosen", async ({ context, page }) => {
        await openAdmin(context, page, who);
        await makePageLongAndWide(page);
        const header = page.getByRole("banner");
        const sidebar = page.locator("aside").filter({ has: page.getByRole("navigation") });
        const nav = sidebar.getByRole("navigation", { name: "Admin" });

        const stuck = async () => {
          expect(await top(header)).toBe(0);
          // The header's 1 px bottom border is not in the menu's own sizes.
          expect(Math.abs((await top(sidebar)) - (await bottom(header)))).toBeLessThanOrEqual(1);
          expect(await bottom(sidebar)).toBeLessThanOrEqual(421);
        };
        await stuck();

        // Two choices: the first in-app move of a visit and a later one.
        const links = nav.getByRole("link");
        for (const index of [-1, -2]) {
          await nav.evaluate((element) => element.scrollTo({ top: element.scrollHeight }));
          const kept = await nav.evaluate((element) => element.scrollTop);
          expect(kept).toBeGreaterThan(0);
          // 40 px: far enough for the header to cover the start of a page.
          await scrollPage(page, index === -1 ? 600 : 40);
          await stuck();

          const link = links.nth(index);
          const href = await link.getAttribute("href");
          await link.click();
          await expect(page).toHaveURL(`${APP_ORIGIN}${href}`, { timeout: 20_000 });
          await expect(link).toHaveAttribute("aria-current", "page");
          await expect(nav.locator("[aria-current]")).toHaveCount(1);
          await expect(page.locator("main h1")).toBeVisible({ timeout: 20_000 });

          expect(await nav.evaluate((element) => element.scrollTop)).toBe(kept);
          await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
          await stuck();
        }
      });

      test("the header's own buttons never move the page", async ({ context, page }) => {
        await openAdmin(context, page, who);
        await makePageLongAndWide(page);
        await scrollPage(page, 600);
        const y = () => page.evaluate(() => Math.round(window.scrollY));
        const bell = page.getByRole("button", { name: /^Notifications/ });
        const list = page.getByRole("menu");

        await pressInPlace(page, bell);
        await expect(list).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(list).toBeHidden();
        await expect(bell).toBeFocused();
        expect(await y()).toBe(600);

        // The keyboard, back to the logo link and on to the bell again.
        await page.getByRole("link", { name: "Admin home" }).focus();
        await bell.focus();
        expect(await y()).toBe(600);

        // The bell's list closes when the page changes (here: Back).
        await page.getByRole("navigation", { name: "Admin" }).getByRole("link").nth(1).click();
        await expect(page).not.toHaveURL(`${APP_ORIGIN}/admin`, { timeout: 20_000 });
        await bell.click();
        await expect(list).toBeVisible();
        await page.goBack();
        await expect(page).toHaveURL(`${APP_ORIGIN}/admin`);
        await expect(list).toBeHidden();
      });
    });

    for (const size of [
      { width: 1280, height: 720 },
      { width: 375, height: 667 },
    ])
      test(`tabs open with the keyboard and fit at ${size.width} px`, async ({ context, page }) => {
        test.setTimeout(120_000);
        await page.setViewportSize(size);
        await openAdmin(context, page, who);
        for (const [label, addresses] of Object.entries(TABS[who.role])) {
          if (size.width < 768)
            await page.getByRole("button", { name: /^Open admin menu/ }).click();
          await page
            .getByRole("navigation", { name: "Admin", exact: true })
            .getByRole("link", { name: new RegExp(`^${label}(,|$)`) })
            .click();
          const links = page.getByRole("navigation", { name: `${label} tabs` }).getByRole("link");
          await expect(page).toHaveURL(APP_ORIGIN + addresses[0], { timeout: 20_000 });
          await expect(links).toHaveCount(addresses.length);
          for (const [index, address] of addresses.entries()) {
            await links.nth(index).focus();
            await page.keyboard.press("Enter");
            await expect(page).toHaveURL(APP_ORIGIN + address, { timeout: 20_000 });
            await expect(links.nth(index)).toHaveAttribute("aria-current", "page");
            await expect(page.locator("main h1")).toBeVisible({ timeout: 20_000 });
            expect(
              await page.evaluate(
                () => document.documentElement.scrollWidth - document.documentElement.clientWidth
              ),
              `${address} scrolls sideways`
            ).toBeLessThanOrEqual(0);
          }
          const { violations } = await new AxeBuilder({ page })
            .include(`nav[aria-label="${label} tabs"]`)
            .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
            .analyze();
          expect(violations.map((violation) => violation.id)).toEqual([]);
        }
      });

    if (who.role !== "admin")
      test("pages outside the role's menu are refused at their own address", async ({
        context,
        page,
      }) => {
        test.setTimeout(180_000);
        await openAdmin(context, page, who);
        const own = new Set(navPages(navFor(who.staffRole)).map(({ href }) => href));
        // The evidence desk is off by a switch, not by role.
        const others = ADMIN_NAV.filter(({ href, flag }) => !flag && !own.has(href));
        expect(others.length).toBeGreaterThan(5);
        for (const { href } of others) {
          // The redirect can start before the page has loaded, and WebKit reports
          // that as a failed goto. A tab each keeps a late redirect out of the next.
          const tab = await context.newPage();
          await tab.goto(href, { waitUntil: "commit" });
          await expect(tab, href).toHaveURL(`${APP_ORIGIN}/admin`, { timeout: 20_000 });
          await tab.close();
        }
      });

    if (who.role === "admin")
      test("an address with filters keeps them under the tabs", async ({ context, page }) => {
        await openAdmin(context, page, who);
        const address = `${APP_ORIGIN}/admin/payments?status=needs_attention`;
        await page.goto(address);
        const tabs = page.getByRole("navigation", { name: "Money tabs" });
        await expect(tabs.getByRole("link", { name: "Payments & refunds" })).toHaveAttribute(
          "aria-current",
          "page"
        );
        await expect(page).toHaveURL(address);
      });

    test.describe("phone size", () => {
      test.use({ viewport: { width: 375, height: 667 } });

      test("the menu closes after a choice and the header stays", async ({ context, page }) => {
        await openAdmin(context, page, who);
        await makePageLongAndWide(page);
        const header = page.getByRole("banner");
        const menu = page.getByRole("dialog", { name: "Admin menu" });
        await scrollPage(page, 600);
        expect(await top(header)).toBe(0);

        // Closing the menu without a choice leaves the page where it was.
        await pressInPlace(page, page.getByRole("button", { name: /^Open admin menu/ }));
        await expect(menu).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(menu).toBeHidden();
        await expect(page.getByRole("button", { name: /^Open admin menu/ })).toBeFocused();
        expect(await page.evaluate(() => Math.round(window.scrollY))).toBe(600);

        await page.getByRole("button", { name: /^Open admin menu/ }).click();
        const link = menu.getByRole("link").last();
        const href = await link.getAttribute("href");
        await link.click();
        await expect(page).toHaveURL(`${APP_ORIGIN}${href}`, { timeout: 20_000 });
        await expect(menu).toBeHidden();
        await expect(page.locator("main h1")).toBeVisible({ timeout: 20_000 });
        await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
        expect(await top(header)).toBe(0);

        // The phone's Back button also closes an open menu.
        await page.getByRole("button", { name: /^Open admin menu/ }).click();
        await expect(menu).toBeVisible();
        await page.goBack();
        await expect(page).toHaveURL(`${APP_ORIGIN}/admin`);
        await expect(menu).toBeHidden();
      });
    });
  });
}
