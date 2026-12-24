import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { E2E_FIXTURE } from "../../scripts/lib/foundation-e2e-target.mjs";
import {
  browserSessionCookies,
  queryTestCopy,
  readTestCopy,
  type PersonKey,
} from "./support/test-copy";

// Growth, on the restored website in foundation mode against the private test
// copy: an admin's Home shows six totals and leads to the Growth page, with
// graphs and popular posts that match the records; moderators and governors get
// none of it, on Home or at the page's own address. The copy has no Cloudflare connection, so visits read
// "Not available". For the governor the moderator's role is changed for that
// test only (a trusted local step on the copy). It only reads otherwise.

const APP_ORIGIN = `http://127.0.0.1:${E2E_FIXTURE.appPort}`;
const API_ORIGIN = `http://127.0.0.1:${E2E_FIXTURE.apiPort}`;

test.use({ serviceWorkers: "block" });

function setModeratorRole(role: "moderator" | "governor") {
  queryTestCopy(
    `update private.staff_roles set role = '${role}' where revoked_at is null and user_id = ` +
      "(select id from auth.users where email = 'moderator@verifymzansi.test');"
  );
}

/** Signs in; only the copy's website and its gateway can be reached. */
async function openHome(context: BrowserContext, page: Page, person: PersonKey) {
  await context.route("**/*", (route) => {
    const { origin } = new URL(route.request().url());
    return origin === APP_ORIGIN || origin === API_ORIGIN
      ? route.continue()
      : route.abort("blockedbyclient");
  });
  const { cookies } = await browserSessionCookies(readTestCopy(), person);
  await context.addCookies(cookies.map((cookie) => ({ ...cookie, url: APP_ORIGIN })));
  await page.goto("/admin");
  await expect(page.getByRole("heading", { name: "Queues" })).toBeVisible({ timeout: 20_000 });
}

async function expectNoSidewaysScroll(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    )
  ).toBeLessThanOrEqual(0);
}

for (const size of [
  { width: 1280, height: 800 },
  { width: 375, height: 667 },
]) {
  test(`an admin sees growth in totals at ${size.width} px`, async ({ context, page }) => {
    await page.setViewportSize(size);
    await openHome(context, page, "admin");
    // Home: the totals only, and the way to the rest.
    const summary = page.getByRole("region", { name: "Growth" });
    await expect(summary.locator("dl > div")).toHaveCount(6, { timeout: 20_000 });
    await expect(page.getByRole("group", { name: "Period of the graphs" })).toHaveCount(0);
    await expect(page.getByText(/^(Top pages|Most viewed posts)$/)).toHaveCount(0);
    await expectNoSidewaysScroll(page);
    await summary.getByRole("link", { name: "See graphs and top posts" }).focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(`${APP_ORIGIN}/admin/growth`, { timeout: 20_000 });
    await expect(page.getByRole("heading", { level: 1, name: "Growth" })).toBeVisible();

    const growth = page.getByRole("region", { name: "Totals and graphs" });
    const total = (label: string) =>
      growth.locator("dl > div").filter({ has: page.getByText(label, { exact: true }) });

    const accounts = queryTestCopy(
      "select count(*) from auth.users u where u.is_anonymous is false and u.deleted_at is null " +
        "and not exists (select 1 from private.account_closures c where c.user_id = u.id);"
    ).trim();
    await expect(total("Accounts").locator("dd > p").first()).toHaveText(accounts, {
      timeout: 20_000,
    });
    await expect(total("Live posts").locator("dd > p").first()).toHaveText(/^\d+$/);
    await expect(total("Visits in the last 30 minutes")).toContainText("Not available");
    await expect(total("Visits in the last 30 minutes")).toContainText(
      "Cloudflare is not connected."
    );

    // The period changes every graph; every day is in the table.
    const chart = growth.getByRole("region", { name: "New accounts", exact: true });
    await expect(chart).toContainText("in the last 28 days");
    await growth.getByRole("button", { name: "7 days" }).click();
    await expect(chart).toContainText("in the last 7 days");
    await chart.locator("summary").focus();
    await page.keyboard.press("Enter");
    await expect(chart.getByRole("row")).toHaveCount(8);
    await expectNoSidewaysScroll(page);
    await growth.getByRole("button", { name: "90 days" }).click();
    await expect(chart.getByRole("row")).toHaveCount(91);
    await expectNoSidewaysScroll(page);

    const { violations } = await new AxeBuilder({ page })
      .include('section[aria-labelledby="growth-figures"]')
      .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
      .analyze();
    expect(violations.map((violation) => violation.id)).toEqual([]);
    // Totals only: nobody's email or account number.
    await expect(growth).not.toContainText(/@verifymzansi\.test/);
  });
}

for (const role of ["moderator", "governor"] as const) {
  test.describe(`growth: ${role}`, () => {
    test.beforeAll(() => {
      if (role === "governor") setModeratorRole("governor");
    });
    test.afterAll(() => {
      if (role === "governor") setModeratorRole("moderator");
    });

    test(`a ${role} gets none of it`, async ({ context, page }) => {
      await openHome(context, page, "moderator");
      await expect(page.getByRole("heading", { name: "Growth" })).toHaveCount(0);
      for (const path of ["/admin", "/admin/growth"]) {
        const reply = await context.request.get(`${APP_ORIGIN}${path}`);
        expect(await reply.text()).not.toMatch(/Visits in the last 30 minutes|Most viewed posts/);
      }
      // WebKit reports a redirect during the load as a failed goto.
      await page.goto("/admin/growth", { waitUntil: "commit" });
      await expect(page).toHaveURL(`${APP_ORIGIN}/admin`, { timeout: 20_000 });
      await expect(page.getByRole("link", { name: /Growth|graphs/ })).toHaveCount(0);
    });
  });
}
