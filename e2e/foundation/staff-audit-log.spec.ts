import { randomUUID } from "node:crypto";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { E2E_FIXTURE } from "../../scripts/lib/foundation-e2e-target.mjs";
import {
  browserSessionCookies,
  queryTestCopy,
  readTestCopy,
  type PersonKey,
} from "./support/test-copy";

// The audit log joins repeated views of one case into a line that opens to
// every record, on the restored website in foundation mode against the private
// test copy, for each role that may open the page; the others are refused.
//
// The records are made for one synthetic case and removed afterwards. The copy
// has a moderator and an admin: for the governor the moderator's role is
// changed for that test only (a trusted local step on the copy).

const APP_ORIGIN = `http://127.0.0.1:${E2E_FIXTURE.appPort}`;
const API_ORIGIN = `http://127.0.0.1:${E2E_FIXTURE.apiPort}`;
const CASE = randomUUID();
const LOG = `/admin/audit-log?target=${CASE}`;
const staffId = (person: "moderator" | "admin") =>
  `(select id from auth.users where email = '${person}@verifymzansi.test')`;

test.use({ serviceWorkers: "block" });

/** Newest first: 13 views by the moderator, one for another reason, then 50 by the admin. */
test.beforeAll(() => {
  const views = (person: "moderator" | "admin", reason: string, from: number, to: number) =>
    "insert into private.evidence_access_log " +
    "(staff_id, case_id, purpose, case_version, claim_generation, artifact_ids, accessed_at) " +
    `select ${staffId(person)}, '${CASE}', '${reason}', 1, 1, '{}', ` +
    `statement_timestamp() - make_interval(secs => 60 + 2 * n) from generate_series(${from}, ${to}) n;`;
  queryTestCopy(
    "insert into private.evidence_cases (id, subject_id, kind, status) select " +
      `'${CASE}', id, 'registration', 'closed' from auth.users ` +
      "where email = 'invited-member@verifymzansi.test';" +
      views("moderator", "routine_review", 0, 12) +
      views("moderator", "appeal_review", 13, 13) +
      views("admin", "routine_review", 14, 63)
  );
});

test.afterAll(() => {
  queryTestCopy(
    "begin; set local vm.retention = 'on'; " +
      `delete from private.evidence_access_log where case_id = '${CASE}'; ` +
      `delete from private.evidence_cases where id = '${CASE}'; commit;`
  );
});

function setModeratorRole(role: "moderator" | "governor") {
  queryTestCopy(
    `update private.staff_roles set role = '${role}' where revoked_at is null and user_id = ` +
      `${staffId("moderator")};`
  );
}

/** Signs in; only the copy's website and its gateway can be reached. */
async function signIn(context: BrowserContext, person: PersonKey) {
  await context.route("**/*", (route) => {
    const { origin } = new URL(route.request().url());
    return origin === APP_ORIGIN || origin === API_ORIGIN
      ? route.continue()
      : route.abort("blockedbyclient");
  });
  const { cookies } = await browserSessionCookies(readTestCopy(), person);
  await context.addCookies(cookies.map((cookie) => ({ ...cookie, url: APP_ORIGIN })));
}

const groups = (page: Page) => page.locator("main details");

async function expectNoSidewaysScroll(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    )
  ).toBeLessThanOrEqual(0);
}

for (const { role, person } of [
  { role: "governor", person: "moderator" },
  { role: "admin", person: "admin" },
] as const) {
  test.describe(`audit log: ${role}`, () => {
    test.beforeAll(() => {
      if (person === "moderator") setModeratorRole("governor");
    });
    test.afterAll(() => {
      if (person === "moderator") setModeratorRole("moderator");
    });

    for (const size of [
      { width: 1280, height: 800 },
      { width: 375, height: 667 },
    ]) {
      test(`repeated views open to every record at ${size.width} px`, async ({ context, page }) => {
        await page.setViewportSize(size);
        await signIn(context, person);
        await page.goto(LOG);

        // Page 1: 13 views, the one with another reason, and the first 36 of 50.
        await expect(page.getByText("64 entries · Page 1 of 2")).toBeVisible({ timeout: 20_000 });
        await expect(page.getByText(/^50 entries on this page, shown in 3 lines/)).toBeVisible();
        await expect(page.getByText("13 entries", { exact: true })).toBeVisible();
        await expect(page.getByText("36 entries on this page", { exact: true })).toBeVisible();
        await expect(page.getByText(/may be more of these on another page/)).toHaveCount(1);
        await expect(groups(page)).toHaveCount(2);
        await expectNoSidewaysScroll(page);

        // With the keyboard: the group opens in place, every record inside it.
        const first = groups(page).first();
        const records = first.getByRole("listitem");
        await expect(records).toHaveCount(0);
        await first.locator("summary").focus();
        await page.keyboard.press("Enter");
        await expect(records).toHaveCount(13);
        await expect(records.last()).toBeVisible();
        await expect(records.last()).toContainText("Reason: routine_review");
        const times = await records.evaluateAll((items) =>
          items.map((item) => /\d\d:\d\d:\d\d/.exec(item.textContent ?? "")?.[0])
        );
        expect(new Set(times).size).toBe(13);
        await expectNoSidewaysScroll(page);
        const { violations } = await new AxeBuilder({ page })
          .include("main ol")
          .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
          .analyze();
        expect(violations.map((violation) => violation.id)).toEqual([]);
        await page.keyboard.press("Enter");
        await expect(records).toHaveCount(0);

        // Page 2 holds the rest, so both pages together show all 64.
        await page.getByRole("link", { name: "Older entries" }).click();
        await expect(page.getByText("64 entries · Page 2 of 2")).toBeVisible({ timeout: 20_000 });
        await expect(page.getByText("14 entries on this page", { exact: true })).toBeVisible();

        // The reason filter still finds a single record, on a line of its own.
        await page.goto(`${LOG}&q=appeal`);
        await expect(page.getByText("1 entry", { exact: true })).toBeVisible({ timeout: 20_000 });
        await expect(groups(page)).toHaveCount(0);
      });
    }
  });
}

for (const { who, person, sentTo } of [
  { who: "a moderator", person: "moderator", sentTo: "/admin" },
  { who: "a member", person: "verifiedMember", sentTo: "/dashboard" },
] as const) {
  test(`${who} cannot open the audit log`, async ({ context, page }) => {
    await signIn(context, person);
    // The reply itself holds no record, whatever the browser would show of it.
    const reply = await context.request.get(`${APP_ORIGIN}${LOG}`);
    expect(await reply.text()).not.toMatch(/ID evidence opened|routine_review/);
    await page.goto(LOG);
    await expect(page).toHaveURL(`${APP_ORIGIN}${sentTo}`, { timeout: 20_000 });
    await expect(page.getByText(/ID evidence opened/)).toHaveCount(0);
  });
}
